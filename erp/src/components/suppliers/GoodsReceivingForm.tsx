'use client';

import { useState, useCallback, useMemo } from 'react';
import { Minus, Plus, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
// M16-02 (BUG-49): per-line batch number / expiry date capture.
import { GrnBatchFields } from '@/components/suppliers/GrnBatchFields';

export interface POLine {
  id: string;
  lineType?: 'PRODUCT' | 'RAW_MATERIAL';
  variantId?: string | null;
  rawMaterialId?: string | null;
  productNameSnapshot: string;
  variantDescriptionSnapshot: string;
  orderedQty: number;
  receivedQty: number;
  isFullyReceived: boolean;
  expectedCostPrice: string | number;
  actualCostPrice?: string | number | null;
  variant: {
    sku: string;
    form?: string | null;
    packSize?: string | null;
    unitName?: string;
    unitShortLabel?: string;
    unitAllowDecimal?: boolean;
    costPrice: string | number;
    stockQuantity: number;
    imageUrls: string[];
    product: { name: string };
  } | null;
}

export interface PurchaseOrderDetail {
  id: string;
  status: string;
  totalAmount: string | number;
  expectedDeliveryDate?: string | null;
  notes?: string | null;
  createdAt: string;
  supplier: {
    id: string;
    name: string;
    phone: string;
    whatsappNumber?: string | null;
    contactName?: string | null;
  };
  createdBy: { id: string; email: string };
  lines: POLine[];
}

interface ReceivingEntry {
  thisQty: number;
  thisQtyInput: string;
  actualCostPrice: string;
  /** M16-02 (BUG-49): optional batch traceability captured on this receipt. */
  batchNumber: string;
  /** M16-02 (BUG-49): local `YYYY-MM-DD` from the date input; '' = not tracked. */
  expiryDate: string;
}

interface GoodsReceivingFormProps {
  po: PurchaseOrderDetail;
  onCancel?: () => void;
  onSuccess: (result: {
    costPricesChanged: Array<{
      variantId?: string;
      rawMaterialId?: string;
      itemName?: string;
      oldCostPrice: string;
      newCostPrice: string;
    }>;
    costPriceChangedCount: number;
  }) => void;
  cancelLabel?: string;
}

export function GoodsReceivingForm({
  po,
  onCancel,
  onSuccess,
  cancelLabel = 'Cancel',
}: GoodsReceivingFormProps) {
  const [receivingEntries, setReceivingEntries] = useState<Record<string, ReceivingEntry>>({});
  const [submitting, setSubmitting] = useState(false);

  // Seed the per-line entry state from the PO. This runs during render (React's
  // "adjust state when props change" pattern) instead of in an effect: the
  // entries are derived from `po.lines`, and seeding them in an effect caused a
  // cascading second render on every PO load. The `po` identity guard keeps
  // in-flight edits intact when the component re-renders for its own reasons.
  const [seededPo, setSeededPo] = useState<PurchaseOrderDetail | null>(null);
  if (seededPo !== po) {
    setSeededPo(po);
    const entries: Record<string, ReceivingEntry> = {};
    for (const line of po.lines) {
      if (!line.isFullyReceived) {
        entries[line.id] = {
          thisQty: 0,
          thisQtyInput: '0',
          actualCostPrice: String(line.expectedCostPrice),
          batchNumber: '',
          expiryDate: '',
        };
      }
    }
    setReceivingEntries(entries);
  }

  const displayableLines = useMemo(
    () => po.lines.filter((line) => !line.isFullyReceived),
    [po.lines],
  );

  const updateQty = useCallback((lineId: string, qty: number, inputText?: string) => {
    setReceivingEntries((prev) => ({
      ...prev,
      [lineId]: {
        ...prev[lineId]!,
        thisQty: qty,
        thisQtyInput: inputText ?? String(qty),
      },
    }));
  }, []);

  const updateCostPrice = useCallback((lineId: string, value: string) => {
    setReceivingEntries((prev) => ({
      ...prev,
      [lineId]: { ...prev[lineId]!, actualCostPrice: value },
    }));
  }, []);

  // M16-02 (BUG-49): keep the batch traceability fields in the same line-entry
  // state as qty/cost so the POST payload is built from one source.
  const updateBatchNumber = useCallback((lineId: string, value: string) => {
    setReceivingEntries((prev) => ({
      ...prev,
      [lineId]: { ...prev[lineId]!, batchNumber: value },
    }));
  }, []);

  const updateExpiryDate = useCallback((lineId: string, value: string) => {
    setReceivingEntries((prev) => ({
      ...prev,
      [lineId]: { ...prev[lineId]!, expiryDate: value },
    }));
  }, []);

  const totalItems = useMemo(
    () =>
      Object.values(receivingEntries).reduce(
        (sum, entry) => sum + (Number.isFinite(entry.thisQty) ? entry.thisQty : 0),
        0,
      ),
    [receivingEntries],
  );

  const lineCount = useMemo(
    () => Object.values(receivingEntries).filter((entry) => entry.thisQty > 0).length,
    [receivingEntries],
  );

  const handleSubmit = useCallback(async () => {
    for (const line of displayableLines) {
      const entry = receivingEntries[line.id];
      if (!entry || entry.thisQty === 0) continue;

      const remaining = line.orderedQty - line.receivedQty;
      if (entry.thisQty > remaining + 1e-9) {
        toast.error(`${line.productNameSnapshot}: quantity exceeds remaining (${remaining})`);
        return;
      }

      const trimmed = entry.actualCostPrice.trim();
      if (trimmed === '') continue;

      const parsed = Number(trimmed);
      if (Number.isNaN(parsed) || parsed < 0) {
        toast.error(
          `${line.productNameSnapshot}: actual cost price must be a non-negative number`,
        );
        return;
      }
    }

    const receivedLines = displayableLines
      .filter((line) => {
        const entry = receivingEntries[line.id];
        return entry && entry.thisQty > 0;
      })
      .map((line) => {
        const entry = receivingEntries[line.id]!;
        const trimmed = entry.actualCostPrice.trim();
        const isRawMaterial = line.lineType === 'RAW_MATERIAL';
        // M16-02 (BUG-49): send batchNumber/expiryDate only when actually
        // supplied. Raw materials are not batch-tracked.
        const batchNumber = isRawMaterial ? '' : entry.batchNumber.trim();
        const expiryDate = isRawMaterial ? '' : entry.expiryDate;
        return {
          lineId: line.id,
          receivedQty: entry.thisQty,
          actualCostPrice: Number(trimmed !== '' ? trimmed : line.expectedCostPrice),
          ...(batchNumber !== '' ? { batchNumber } : {}),
          // The API contract is `z.string().datetime()`, so the date input's
          // local YYYY-MM-DD is anchored to UTC midnight before sending.
          ...(expiryDate !== '' ? { expiryDate: new Date(`${expiryDate}T00:00:00.000Z`).toISOString() } : {}),
        };
      });

    if (receivedLines.length === 0) {
      toast.error('Enter a quantity greater than 0 for at least one line before confirming.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/store/purchase-orders/${po.id}/receive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ receivedLines }),
      });
      const json = await res.json();

      if (!json.success) {
        toast.error(json.error?.message ?? 'Failed to receive goods');
        return;
      }

      toast.success('Goods received successfully');
      onSuccess({
        costPricesChanged: json.data.costPricesChanged,
        costPriceChangedCount: json.data.costPriceChangedCount,
      });
    } catch {
      toast.error('Network error');
    } finally {
      setSubmitting(false);
    }
  }, [displayableLines, onSuccess, po.id, receivingEntries]);

  if (displayableLines.length === 0) {
    return (
      <div className="space-y-4">
        <div className="rounded-lg border border-mist/40 bg-linen p-6 text-center text-sm text-mist-ink">
          All lines have already been fully received.
        </div>
        {onCancel ? (
          <div className="flex justify-end">
            <Button variant="outline" onClick={onCancel}>
              {cancelLabel}
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="border-mist/40 overflow-x-auto rounded-lg border">
        <Table className="min-w-[980px] [&_td]:px-3 [&_td]:py-3 [&_th]:px-3 [&_th]:py-2.5">
          <TableHeader>
            <TableRow className="bg-linen/40 hover:bg-linen/40">
              <TableHead className="min-w-[240px]">Item</TableHead>
              <TableHead className="min-w-[88px] text-center">Ordered</TableHead>
              <TableHead className="min-w-[88px] text-center">Received</TableHead>
              <TableHead className="min-w-[96px] text-center">Remaining</TableHead>
              <TableHead className="min-w-[190px] text-center">This Receiving</TableHead>
              {/* M16-02 (BUG-49): batch/expiry traceability capture point. */}
              <TableHead className="min-w-[200px] text-left">Batch / Expiry</TableHead>
              <TableHead className="min-w-[130px] text-right">Actual Cost</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {displayableLines.map((line) => {
              const entry = receivingEntries[line.id];
              const remaining = line.orderedQty - line.receivedQty;
              const thisQty = entry?.thisQty ?? 0;
              const isRawMaterial = line.lineType === 'RAW_MATERIAL';
              const allowDecimal =
                isRawMaterial || line.variant?.unitAllowDecimal === true;
              const unit = isRawMaterial
                ? line.variantDescriptionSnapshot
                : line.variant?.unitShortLabel ?? '';
              const unitSuffix = unit ? ` ${unit}` : '';
              const remainingDisplay = Number.isInteger(remaining) ? remaining : Number(remaining.toFixed(4));

              return (
                <TableRow key={line.id} className="align-middle">
                  <TableCell className="max-w-[320px] whitespace-normal">
                    <p className="text-espresso font-medium">{line.productNameSnapshot}</p>
                    <p className="text-muted-foreground text-xs">
                      {isRawMaterial ? 'Raw material' : line.variantDescriptionSnapshot}
                    </p>
                    <p className="text-mist-ink mt-1 font-mono text-[11px]">
                      {isRawMaterial
                        ? `Unit ${unit}`
                        : `SKU ${line.variant?.sku ?? ''}${unit ? ` · ${unit}` : ''}`}
                    </p>
                  </TableCell>
                  <TableCell className="text-center font-mono text-sm tabular-nums">
                    {line.orderedQty}
                    {unitSuffix && (
                      <span className="text-mist-ink ml-1 text-xs">{unitSuffix.trim()}</span>
                    )}
                  </TableCell>
                  <TableCell className="text-center font-mono text-sm tabular-nums">
                    {line.receivedQty}
                    {unitSuffix && (
                      <span className="text-mist-ink ml-1 text-xs">{unitSuffix.trim()}</span>
                    )}
                  </TableCell>
                  <TableCell className="text-center font-mono text-sm font-medium text-amber-600 tabular-nums">
                    {remainingDisplay}
                    {unitSuffix && (
                      <span className="text-mist-ink ml-1 text-xs">{unitSuffix.trim()}</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-8 w-8 shrink-0"
                        disabled={thisQty <= 0 || submitting}
                        onClick={() => updateQty(line.id, Math.max(0, thisQty - 1))}
                        aria-label={`Decrease receiving quantity for ${line.productNameSnapshot}`}
                      >
                        <Minus className="h-3 w-3" />
                      </Button>
                      {allowDecimal ? (
                        <Input
                          type="number"
                          inputMode="decimal"
                          step="any"
                          className="h-8 w-24 text-center font-mono"
                          min={0}
                          max={remaining}
                          value={entry?.thisQtyInput ?? ''}
                          disabled={submitting}
                          aria-label={`This receiving quantity for ${line.productNameSnapshot}`}
                          onChange={(e) => {
                            const text = e.target.value;
                            const value = Number.parseFloat(text);
                            const parsed = Number.isFinite(value) ? value : 0;
                            const clamped = Math.max(0, Math.min(remaining, parsed));
                            updateQty(line.id, clamped, parsed > remaining ? String(remaining) : text);
                          }}
                        />
                      ) : (
                        <Input
                          type="number"
                          className="h-8 w-20 text-center font-mono"
                          min={0}
                          max={remaining}
                          value={thisQty}
                          disabled={submitting}
                          aria-label={`This receiving quantity for ${line.productNameSnapshot}`}
                          onChange={(e) => {
                            const value = Number.parseInt(e.target.value, 10);
                            if (Number.isNaN(value)) {
                              updateQty(line.id, 0);
                              return;
                            }

                            updateQty(line.id, Math.max(0, Math.min(remaining, value)));
                          }}
                        />
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-8 w-8 shrink-0"
                        disabled={thisQty >= remaining || submitting}
                        onClick={() => updateQty(line.id, Math.min(remaining, thisQty + 1))}
                        aria-label={`Increase receiving quantity for ${line.productNameSnapshot}`}
                      >
                        <Plus className="h-3 w-3" />
                      </Button>
                    </div>
                  </TableCell>
                  {/* M16-02 (BUG-49): modular per-line batch/expiry subcomponent. */}
                  <TableCell className="align-middle">
                    {isRawMaterial ? (
                      <span className="font-body text-mist-ink text-xs">
                        Not tracked for raw materials
                      </span>
                    ) : (
                      <GrnBatchFields
                        lineId={line.id}
                        batchNumber={entry?.batchNumber ?? ''}
                        expiryDate={entry?.expiryDate ?? ''}
                        disabled={submitting}
                        onBatchNumberChange={(value) => updateBatchNumber(line.id, value)}
                        onExpiryDateChange={(value) => updateExpiryDate(line.id, value)}
                      />
                    )}
                  </TableCell>
                  <TableCell className="align-middle text-right">
                    <Input
                      type="text"
                      inputMode="decimal"
                      className="ml-auto h-8 w-24 text-right font-mono"
                      value={entry?.actualCostPrice ?? ''}
                      disabled={submitting}
                      aria-label={`Actual cost price for ${line.productNameSnapshot}`}
                      onChange={(e) => updateCostPrice(line.id, e.target.value)}
                    />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <div className="border-mist/40 bg-linen/50 flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <p className="text-espresso text-sm font-medium">
            {lineCount > 0
              ? `Receiving ${lineCount} line${lineCount === 1 ? '' : 's'}`
              : 'Enter quantities to receive'}
          </p>
          <p className="text-mist-ink mt-1 text-xs leading-relaxed">
            Adjust actual cost prices only when the supplier invoice differs from the expected
            amount. Batch number and expiry date are optional - fill them in to keep the
            received goods traceable in Inventory → Batches.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          {onCancel ? (
            <Button variant="outline" onClick={onCancel} disabled={submitting}>
              {cancelLabel}
            </Button>
          ) : null}
          <Button onClick={handleSubmit} disabled={totalItems === 0 || submitting}>
            {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Confirm Receipt{lineCount > 0 ? ` (${lineCount} line${lineCount === 1 ? '' : 's'})` : ''}
          </Button>
        </div>
      </div>
    </div>
  );
}
