'use client';

import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { UploadCloud } from 'lucide-react';

interface RemittancePreviewRow {
  waybill: string | null;
  orderRef: string | null;
  barcode: string | null;
  amount: string | null;
  fees: string | null;
  status: string | null;
  date: string | null;
}

interface RemittancePreview {
  fileName: string;
  rowCount: number;
  matchableCount: number;
  unmatchedCount: number;
  previewRows: RemittancePreviewRow[];
}

interface RemittanceUploadProps {
  onImport: (file: File) => void;
  /** Disables the confirm button while the import mutation is in flight. */
  isImporting?: boolean;
}

/**
 * Labeled file input for uploading a Trans Express remittance statement
 * (CSV or Excel). The statement is matched against the expected-receivables
 * ledger by waybill, order reference, or barcode.
 *
 * ARGUS #1264: picking a file only parses it into a preview. Nothing settles
 * until the operator explicitly confirms the import.
 */
export function RemittanceUpload({ onImport, isImporting = false }: RemittanceUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<RemittancePreview | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setFile(null);
    setPreview(null);
    setError(null);
    setIsPreviewing(false);
    if (inputRef.current) inputRef.current.value = '';
  };

  const handleFile = async (selected: File | undefined) => {
    if (!selected) return;
    setFile(selected);
    setPreview(null);
    setError(null);
    setIsPreviewing(true);
    try {
      const form = new FormData();
      form.append('file', selected);
      form.append('dryRun', '1');
      const res = await fetch('/api/store/reconciliation/import', {
        method: 'POST',
        body: form,
      });
      const json = (await res.json()) as {
        success: boolean;
        data?: RemittancePreview;
        error?: { message?: string };
      };
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.error?.message ?? 'Could not preview the statement');
      }
      setPreview(json.data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not preview the statement');
    } finally {
      setIsPreviewing(false);
    }
  };

  const handleConfirm = () => {
    if (!file) return;
    onImport(file);
    reset();
  };

  return (
    <div className="space-y-3 rounded-lg border border-espresso/10 bg-linen/40 p-4">
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <UploadCloud className="mt-0.5 h-5 w-5 shrink-0 text-espresso/50" />
          <div className="min-w-0">
            <Label htmlFor="remittance-csv" className="font-medium text-espresso">
              Import Remittance Statement
            </Label>
            <p className="mt-1 max-w-md break-words text-xs text-espresso/50">
              Upload the Trans Express portal export (.csv, .xlsx, or .xls).
              Expected columns:{' '}
              <span className="font-mono text-espresso/70">
                waybill, amount, fees, status, date
              </span>
              . Choosing a file only previews the parsed rows - you confirm before anything is
              settled. Matching is by waybill, order reference, or barcode and is idempotent -
              re-uploading never double-settles.
            </p>
          </div>
        </div>
        <div className="shrink-0">
          <input
            ref={inputRef}
            id="remittance-csv"
            type="file"
            accept=".csv,.xlsx,.xls"
            className="sr-only"
            onChange={(e) => void handleFile(e.target.files?.[0])}
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => inputRef.current?.click()}
            disabled={isPreviewing || isImporting}
          >
            {isPreviewing ? 'Parsing...' : file ? 'Choose another file' : 'Choose file'}
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          {error}
        </div>
      )}

      {file && preview && (
        <div className="space-y-3 rounded-lg border border-espresso/10 bg-pearl p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="break-all font-mono text-xs font-semibold text-espresso">
                {preview.fileName}
              </p>
              <p className="mt-1 text-xs text-espresso/60">
                {preview.rowCount} parsed row{preview.rowCount === 1 ? '' : 's'} ·{' '}
                {preview.matchableCount} matchable
                {preview.unmatchedCount > 0
                  ? ` · ${preview.unmatchedCount} without a waybill/order/barcode`
                  : ''}
              </p>
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" onClick={reset} disabled={isImporting}>
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleConfirm}
                disabled={isImporting || preview.rowCount === 0}
              >
                {isImporting ? 'Importing...' : 'Confirm import'}
              </Button>
            </div>
          </div>

          {preview.rowCount === 0 ? (
            <p className="text-sm text-amber-800">
              No rows were parsed from this file. Check that it is the courier&apos;s statement
              export and try another file.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-120 text-left text-xs">
                <thead>
                  <tr className="border-b border-espresso/10 text-espresso/50">
                    <th className="py-1.5 pr-3 font-medium">Waybill</th>
                    <th className="py-1.5 pr-3 font-medium">Order ref</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Amount</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Fees</th>
                    <th className="py-1.5 pr-3 font-medium">Status</th>
                    <th className="py-1.5 font-medium">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.previewRows.map((row, index) => (
                    <tr key={index} className="border-b border-espresso/5 last:border-0">
                      <td className="py-1.5 pr-3 font-mono">{row.waybill ?? '-'}</td>
                      <td className="py-1.5 pr-3 font-mono">{row.orderRef ?? '-'}</td>
                      <td className="py-1.5 pr-3 text-right font-mono">{row.amount ?? '-'}</td>
                      <td className="py-1.5 pr-3 text-right font-mono">{row.fees ?? '-'}</td>
                      <td className="py-1.5 pr-3">{row.status ?? '-'}</td>
                      <td className="py-1.5">{row.date ?? '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.rowCount > preview.previewRows.length && (
                <p className="mt-2 text-xs text-espresso/50">
                  Showing the first {preview.previewRows.length} of {preview.rowCount} rows.
                </p>
              )}
            </div>
          )}

          <p className="text-xs text-espresso/60">
            Nothing has been imported yet. Confirm to match these rows against the ledger.
          </p>
        </div>
      )}
    </div>
  );
}
