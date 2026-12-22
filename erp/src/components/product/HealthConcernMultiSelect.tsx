'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { usePermissions } from '@/hooks/usePermissions';
import { PERMISSIONS } from '@/lib/constants/permissions';

export interface HealthConcernOption {
  id: string;
  name: string;
  slug: string;
  sortOrder: number;
  productCount: number;
}

interface HealthConcernMultiSelectProps {
  value: string[];
  onChange: (next: string[]) => void;
  idPrefix?: string;
}

/**
 * Controlled picker for tenant-scoped health concerns. Concerns can be added,
 * renamed and removed here (and everywhere else via the shared API), and the
 * selected ids are stored on the product relation.
 */
export function HealthConcernMultiSelect({
  value,
  onChange,
  idPrefix = 'health-concern',
}: HealthConcernMultiSelectProps) {
  const queryClient = useQueryClient();
  const { hasPermission } = usePermissions();
  const canManage =
    hasPermission(PERMISSIONS.PRODUCT.createProduct) ||
    hasPermission(PERMISSIONS.PRODUCT.editProduct);

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery<{
    success: boolean;
    data?: { concerns: HealthConcernOption[] };
  }>({
    queryKey: ['health-concerns'],
    queryFn: async () => {
      const res = await fetch('/api/store/health-concerns');
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error?.message ?? 'Failed to load health concerns');
      }
      return json;
    },
  });
  const concerns = data?.data?.concerns ?? [];

  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');

  const toggle = (concernId: string, checked: boolean) => {
    onChange(
      checked
        ? value.includes(concernId)
          ? value
          : [...value, concernId]
        : value.filter((id) => id !== concernId),
    );
  };

  const createMutation = useMutation({
    mutationFn: async (name: string) => {
      const res = await fetch('/api/store/health-concerns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error?.message ?? 'Failed to add health concern');
      }
      return json.data as HealthConcernOption;
    },
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ['health-concerns'] });
      if (created?.id) onChange([...value, created.id]);
      setNewName('');
      toast.success('Health concern added');
    },
    onError: (mutationError: Error) => toast.error(mutationError.message),
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      const res = await fetch(`/api/store/health-concerns/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error?.message ?? 'Failed to update health concern');
      }
      return json.data as HealthConcernOption;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['health-concerns'] });
      setEditingId(null);
      setEditName('');
      toast.success('Health concern updated');
    },
    onError: (mutationError: Error) => toast.error(mutationError.message),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/store/health-concerns/${id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error?.message ?? 'Failed to remove health concern');
      }
      return id;
    },
    onSuccess: (deletedId) => {
      void queryClient.invalidateQueries({ queryKey: ['health-concerns'] });
      onChange(value.filter((id) => id !== deletedId));
      toast.success('Health concern removed');
    },
    onError: (mutationError: Error) => toast.error(mutationError.message),
  });

  function submitNew() {
    const trimmed = newName.trim();
    if (trimmed.length < 2 || createMutation.isPending) return;
    createMutation.mutate(trimmed);
  }

  function submitEdit(id: string) {
    const trimmed = editName.trim();
    if (trimmed.length < 2 || updateMutation.isPending) return;
    updateMutation.mutate({ id, name: trimmed });
  }

  return (
    <div className="space-y-4 rounded-lg border border-sand/30 bg-linen/40 p-4">
      <p className="font-body text-xs font-semibold uppercase tracking-wider text-mist-ink">
        Health Concerns (shown on storefront)
      </p>

      {canManage && (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                submitNew();
              }
            }}
            placeholder="Add custom health concern (e.g. Joint Care)"
            maxLength={80}
            className="min-w-48 flex-1 bg-white"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={submitNew}
            disabled={newName.trim().length < 2 || createMutation.isPending}
            className="shrink-0 gap-1.5 bg-white"
          >
            <Plus className="h-3.5 w-3.5" />
            {createMutation.isPending ? 'Adding…' : 'Add concern'}
          </Button>
        </div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-7 w-full" />
          ))}
        </div>
      ) : isError ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-[#9B2226]">
          <span>{error instanceof Error ? error.message : 'Could not load health concerns.'}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void refetch()}
            disabled={isFetching}
          >
            {isFetching ? 'Retrying…' : 'Retry'}
          </Button>
        </div>
      ) : concerns.length === 0 ? (
        <p className="text-mist-ink text-sm">
          No health concerns yet. Add one above to tag this product.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {concerns.map((concern) => {
            const id = `${idPrefix}-${concern.id}`;
            const editing = editingId === concern.id;
            if (editing) {
              return (
                <div key={concern.id} className="flex items-center gap-1.5">
                  <Input
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        submitEdit(concern.id);
                      }
                      if (event.key === 'Escape') {
                        setEditingId(null);
                        setEditName('');
                      }
                    }}
                    maxLength={80}
                    className="h-8 min-w-0 flex-1 bg-white"
                    autoFocus
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    aria-label={`Save ${concern.name}`}
                    disabled={editName.trim().length < 2 || updateMutation.isPending}
                    onClick={() => submitEdit(concern.id)}
                  >
                    <Check className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    aria-label={`Cancel editing ${concern.name}`}
                    onClick={() => {
                      setEditingId(null);
                      setEditName('');
                    }}
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              );
            }
            return (
              <div key={concern.id} className="group flex items-center gap-2">
                <Checkbox
                  id={id}
                  checked={value.includes(concern.id)}
                  onCheckedChange={(checkedState) => toggle(concern.id, checkedState === true)}
                />
                <Label
                  htmlFor={id}
                  className="font-body text-espresso min-w-0 flex-1 cursor-pointer truncate text-sm font-normal"
                  title={concern.name}
                >
                  {concern.name}
                </Label>
                {canManage && (
                  <div className="flex shrink-0 items-center gap-0.5 opacity-70 transition-opacity group-hover:opacity-100">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      aria-label={`Edit ${concern.name}`}
                      onClick={() => {
                        setEditingId(concern.id);
                        setEditName(concern.name);
                      }}
                    >
                      <Pencil className="h-3 w-3" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="text-terracotta hover:text-[#9B2226] h-7 w-7"
                      aria-label={`Remove ${concern.name}`}
                      disabled={deleteMutation.isPending}
                      onClick={() => {
                        const used = value.includes(concern.id);
                        const message = used
                          ? `Remove "${concern.name}" from the list? It is selected for this product.`
                          : `Remove "${concern.name}"?`;
                        if (window.confirm(message)) {
                          deleteMutation.mutate(concern.id);
                        }
                      }}
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
