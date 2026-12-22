'use client';

import type { Brand } from '@/hooks/useBrands';
import { Badge } from '@/components/ui/badge';
import { Pencil } from 'lucide-react';
import { ResourceDeleteButton } from '@/components/shared/ResourceDeleteButton';
import { brandDeleteBlockedReason } from '@/lib/brands/brandDelete.core';
import { shouldHandleRowKey } from '@/lib/catalog/listRowKeyboard.core';

interface BrandListProps {
  brands: Brand[];
  canEdit: boolean;
  canDelete: boolean;
  selectedId?: string | null;
  onSelect?: (brand: Brand) => void;
  onEdit?: (brand: Brand) => void;
  onDelete?: (brand: Brand) => void;
}

export function BrandList({
  brands,
  canEdit,
  canDelete,
  selectedId,
  onSelect,
  onEdit,
  onDelete,
}: BrandListProps) {
  if (brands.length === 0) {
    return (
      <div className="rounded-lg border border-sand bg-pearl p-8 text-center text-sm text-mist-ink">
        No brands yet. Create your first brand above.
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-sand bg-pearl p-2">
      {brands.map((brand) => {
        const isSelected = selectedId === brand.id;

        return (
          <div
            key={brand.id}
            role="button"
            tabIndex={0}
            onClick={() => onSelect?.(brand)}
            onKeyDown={(e) => {
              // Keys pressed on the edit/delete buttons bubble here; only keys
              // that originate on the row itself may select it (ARGUS #178).
              if (shouldHandleRowKey(e.key, e.target === e.currentTarget)) {
                e.preventDefault();
                onSelect?.(brand);
              }
            }}
            className={`flex cursor-pointer items-center gap-3 rounded px-2 py-1.5 transition-colors hover:bg-sand/50 ${
              isSelected ? 'bg-sand/70 ring-1 ring-espresso/20' : ''
            }`}
            aria-pressed={isSelected}
          >
            {/* Logo */}
            {brand.logoUrl ? (
              <img
                src={brand.logoUrl}
                alt={brand.name}
                className="h-8 w-8 shrink-0 rounded object-cover"
              />
            ) : (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-mist/20 text-xs text-mist-ink">
                -
              </div>
            )}

            {/* Name */}
            <span className="min-w-0 flex-1 break-words font-body text-sm text-espresso">
              {brand.name}
            </span>

            {/* Product count badge */}
            <Badge variant="secondary" className="shrink-0 bg-sand text-espresso text-xs">
              {brand._count.products}
            </Badge>

            {/* Actions */}
            <div className="flex shrink-0 items-center gap-1">
              {canEdit && (
                <button
                  type="button"
                  className="rounded p-1 text-text-muted transition-colors hover:text-espresso"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEdit?.(brand);
                  }}
                  aria-label={`Edit ${brand.name}`}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              )}
              {/* M04-02: in-use brands show the same disabled lock + tooltip
                  as categories instead of hiding the button entirely. */}
              {canDelete && (
                <ResourceDeleteButton
                  canDelete
                  label={brand.name}
                  onDelete={() => onDelete?.(brand)}
                  blockedReason={brandDeleteBlockedReason(brand._count.products)}
                />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
