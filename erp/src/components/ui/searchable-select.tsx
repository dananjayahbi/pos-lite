'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

export interface SearchableSelectOption {
  value: string;
  label: string;
}

interface SearchableSelectProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: SearchableSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  /** Minimum characters before matching options are shown (0 shows all). */
  minSearchChars?: number;
  /** Cap the number of rendered options; extra matches stay searchable. */
  maxResults?: number;
  disabled?: boolean;
  clearable?: boolean;
  className?: string;
  /** Optional server-side search hook (called whenever the search text changes). */
  onSearchChange?: (query: string) => void;
  isLoading?: boolean;
  loadingMessage?: string;
}

/**
 * Small combobox for long option lists (courier districts/cities).
 * Keeps the trigger compact like an Input and opens a Popover so the list is
 * never clipped by sheet scroll containers.
 */
export function SearchableSelect({
  id,
  value,
  onChange,
  options,
  placeholder = 'Select an option',
  searchPlaceholder = 'Search…',
  emptyMessage = 'No options found',
  minSearchChars = 0,
  maxResults = 50,
  disabled = false,
  clearable = false,
  className,
  onSearchChange,
  isLoading = false,
  loadingMessage = 'Loading...',
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const selected = options.find((option) => option.value === value);

  const term = query.trim().toLowerCase();
  const meetsMinChars = term.length >= minSearchChars;

  const matches = useMemo(() => {
    if (minSearchChars > 0 && !meetsMinChars) return [];
    // Async/server-searched callers supply already-filtered options (server
    // matches can include fields not visible in the label, e.g. barcode).
    if (onSearchChange) return options;
    if (!term) return options;
    return options.filter((option) => option.label.toLowerCase().includes(term));
  }, [options, query, minSearchChars, meetsMinChars, term, onSearchChange]);

  const visibleOptions = useMemo(
    () => matches.slice(0, Math.max(maxResults, 1)),
    [matches, maxResults],
  );

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    setActiveIndex(0);
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    onSearchChange?.(query);
  }, [query, onSearchChange]);

  function selectOption(option: SearchableSelectOption) {
    onChange(option.value);
    setOpen(false);
  }

  function clearSelection() {
    onChange('');
    setOpen(false);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (visibleOptions.length === 0) return;
      setActiveIndex((index) => (Math.min(index, visibleOptions.length - 1) + 1) % visibleOptions.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (visibleOptions.length === 0) return;
      setActiveIndex(
        (index) =>
          (Math.max(Math.min(index, visibleOptions.length - 1), 0) - 1 + visibleOptions.length) %
          visibleOptions.length,
      );
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const option = visibleOptions[Math.min(activeIndex, visibleOptions.length - 1)];
      if (option) selectOption(option);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
    }
  }

  return (
    <div className={className}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            id={id}
            type="button"
            role="combobox"
            aria-expanded={open}
            disabled={disabled}
            className={cn(
              'border-input flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-lg border bg-transparent px-2.5 py-1 text-left text-base transition-colors outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-3 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 md:text-sm',
              !selected && 'text-muted-foreground',
            )}
          >
            <span className="truncate">{selected ? selected.label : placeholder}</span>
            <ChevronDown className="text-mist-ink h-4 w-4 shrink-0 opacity-70" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={4}
          className="bg-pearl border-mist w-[var(--radix-popover-trigger-width)] min-w-[220px] p-0"
        >
          <div className="border-mist relative border-b">
            <Search className="text-mist-ink pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder || 'Search options'}
              autoFocus
              className="placeholder:text-muted-foreground h-9 w-full bg-transparent pr-3 pl-8 text-sm outline-none"
            />
          </div>

          <div
            className="max-h-60 overflow-y-auto overscroll-contain p-1"
            role="listbox"
            onWheel={(event) => event.stopPropagation()}
          >
            {isLoading ? (
              <p className="text-mist-ink px-2.5 py-3 text-center text-xs">
                {loadingMessage}
              </p>
            ) : !meetsMinChars ? (
              <p className="text-mist-ink px-2.5 py-3 text-center text-xs">
                Type at least {minSearchChars} characters to search
              </p>
            ) : visibleOptions.length === 0 ? (
              <p className="text-mist-ink px-2.5 py-3 text-center text-xs">{emptyMessage}</p>
            ) : (
              visibleOptions.map((option, index) => {
                const isSelected = option.value === value;
                const isActive = index === Math.min(activeIndex, visibleOptions.length - 1);
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => selectOption(option)}
                    className={cn(
                      'text-espresso flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors',
                      isActive && 'bg-linen',
                    )}
                  >
                    <Check
                      className={cn(
                        'text-terracotta h-3.5 w-3.5 shrink-0',
                        isSelected ? 'opacity-100' : 'opacity-0',
                      )}
                    />
                    <span className="truncate">{option.label}</span>
                  </button>
                );
              })
            )}
          </div>

          {meetsMinChars && matches.length > maxResults ? (
            <p className="border-mist text-mist-ink border-t px-2.5 py-1.5 text-[11px]">
              Showing first {maxResults} of {matches.length} matches - keep typing to narrow down.
            </p>
          ) : null}

          {clearable && value ? (
            <div className="border-mist border-t p-1">
              <button
                type="button"
                onClick={clearSelection}
                className="text-mist-ink hover:bg-linen hover:text-espresso w-full rounded-md px-2.5 py-1.5 text-left text-xs transition-colors"
              >
                Clear selection
              </button>
            </div>
          ) : null}
        </PopoverContent>
      </Popover>
    </div>
  );
}
