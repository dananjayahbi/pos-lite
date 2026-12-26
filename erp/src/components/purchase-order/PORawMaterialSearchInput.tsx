'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { useQuery } from '@tanstack/react-query';

import { Input } from '@/components/ui/input';
import { formatRupee } from '@/lib/format';
import { useDropdownAnchor, dropdownPanelStyle } from '@/hooks/useDropdownAnchor';

import { poQueryKeys } from './poQueryKeys';

/**
 * Debounced raw-material search for a PO line. Mirrors POVariantSearchInput
 * (portal dropdown, selection-only callback) so the line editor stays simple.
 */

export interface RawMaterialSearchResult {
  id: string;
  name: string;
  categoryName: string;
  unit: string;
  unitName: string;
  unitShortLabel: string;
  unitCost: number;
  quantity: number;
}

interface PORawMaterialSearchInputProps {
  lineNumber: number;
  onSelect: (material: RawMaterialSearchResult) => void;
  disabled?: boolean | undefined;
}

export function PORawMaterialSearchInput({
  lineNumber,
  onSelect,
  disabled,
}: PORawMaterialSearchInputProps) {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const { setAnchor, rect, measure } = useDropdownAnchor(open);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const { data } = useQuery<{ success: boolean; data: RawMaterialSearchResult[] }>({
    queryKey: poQueryKeys.rawMaterialSearch(debouncedSearch),
    queryFn: () =>
      fetch(
        `/api/store/purchase-orders/raw-material-options?search=${encodeURIComponent(debouncedSearch)}`,
      ).then((r) => r.json()),
    enabled: debouncedSearch.length >= 1,
  });

  const results = data?.data ?? [];

  useEffect(() => {
    function handleClick(event: MouseEvent) {
      const target = event.target as Node;
      if (panelRef.current?.contains(target)) return;
      if (containerRef.current && !containerRef.current.contains(target)) {
        setOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const handleSelect = useCallback(
    (material: RawMaterialSearchResult) => {
      onSelect(material);
      setSearch('');
      setDebouncedSearch('');
      setOpen(false);
    },
    [onSelect],
  );

  const showPanel = open && results.length > 0 && rect !== null;

  return (
    <div ref={containerRef} className="relative">
      <Input
        ref={setAnchor}
        aria-label={`Search raw material for line ${lineNumber}`}
        placeholder={`Search raw material for line ${lineNumber}…`}
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          measure();
          setOpen(true);
        }}
        onFocus={() => {
          if (search.length > 0) {
            measure();
            setOpen(true);
          }
        }}
        disabled={disabled}
      />
      {showPanel &&
        rect &&
        createPortal(
          <div
            ref={panelRef}
            className="z-[9999] overflow-y-auto rounded-lg border border-sand/30 bg-pearl shadow-lg"
            style={{ ...dropdownPanelStyle(rect), maxHeight: rect.maxHeight }}
          >
            {results.map((material) => (
              <button
                key={material.id}
                type="button"
                className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-linen"
                onClick={() => handleSelect(material)}
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-espresso">{material.name}</p>
                  <p className="text-xs text-mist-ink">
                    {material.categoryName} · Unit: {material.unitShortLabel} · Stock:{' '}
                    {material.quantity}
                  </p>
                </div>
                <span className="shrink-0 font-mono text-xs text-mist-ink">
                  {formatRupee(material.unitCost)} / {material.unitShortLabel}
                </span>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
