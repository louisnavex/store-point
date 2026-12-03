'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { buildCsv, parseCsv } from '@/lib/csv';
import { formatMoney } from '@/lib/utils';
import { bulkImportProducts, type BulkImportRowPayload } from './actions';

interface ParsedPreviewRow {
  rowNum: number;
  payload: BulkImportRowPayload | null;
  error?: string;
  rawSku: string;
  rawName: string;
}

function parseBoolCell(raw: string | undefined, defaultVal: boolean): boolean {
  const v = (raw ?? '').trim().toLowerCase();
  if (!v) return defaultVal;
  if (['false', '0', 'no', 'n', 'inactive', 'off'].includes(v)) return false;
  if (['true', '1', 'yes', 'y', 'active', 'on'].includes(v)) return true;
  return defaultVal;
}

function parseMoneyCell(raw: string | undefined): number | null {
  const cleaned = (raw ?? '').replace(/[^0-9.-]/g, '').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

function parseIntCell(raw: string | undefined): number | null {
  const cleaned = (raw ?? '').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isInteger(num) || num < 0) return null;
  return num;
}

function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function parseCatalogCsv(text: string, canSeeCost: boolean): ParsedPreviewRow[] {
  const matrix = parseCsv(text);
  if (matrix.length < 2) return [];
  const headerKeys = matrix[0]!.map(normalizeHeader);

  const findCol = (...candidates: string[]) =>
    headerKeys.findIndex((h) => candidates.some((c) => h === c || h.startsWith(c)));

  const skuIdx = findCol('sku', 'code', 'barcode');
  const nameIdx = findCol('name', 'product', 'title');
  const descIdx = findCol('description', 'desc', 'details');
  const catIdx = findCol('category', 'categoryname');
  const costIdx = findCol('cost');
  const sellIdx = findCol('sell', 'price', 'sellprice', 'unitprice');
  const stockIdx = findCol('stock', 'stockqty', 'qty', 'quantity', 'onhand');
  const lowIdx = findCol('lowstock', 'threshold', 'reorder');
  const activeIdx = findCol('active', 'enabled', 'status');
  const trackIdx = findCol('trackstock', 'tracked');

  if (skuIdx === -1 || nameIdx === -1 || sellIdx === -1) {
    return [
      {
        rowNum: 1,
        rawSku: '',
        rawName: '',
        payload: null,
        error: 'CSV header must include SKU, Name, and Sell columns.',
      },
    ];
  }

  return matrix.slice(1).map((cols, idx) => {
    const rowNum = idx + 2;
    const sku = (cols[skuIdx] ?? '').trim();
    const name = (cols[nameIdx] ?? '').trim();
    if (!sku || !name) {
      return {
        rowNum,
        rawSku: sku,
        rawName: name,
        payload: null,
        error: 'SKU and Name are required.',
      };
    }

    const sellCents = parseMoneyCell(cols[sellIdx]);
    if (sellCents === null) {
      return {
        rowNum,
        rawSku: sku,
        rawName: name,
        payload: null,
        error: 'Invalid sell price.',
      };
    }

    const costCents =
      canSeeCost && costIdx >= 0 && (cols[costIdx] ?? '').trim() !== ''
        ? parseMoneyCell(cols[costIdx])
        : undefined;
    if (costCents === null) {
      return {
        rowNum,
        rawSku: sku,
        rawName: name,
        payload: null,
        error: 'Invalid cost price.',
      };
    }

    const stockQty =
      stockIdx >= 0 && (cols[stockIdx] ?? '').trim() !== ''
        ? parseIntCell(cols[stockIdx])
        : undefined;
    if (stockQty === null) {
      return {
        rowNum,
        rawSku: sku,
        rawName: name,
        payload: null,
        error: 'Stock must be a non-negative integer.',
      };
    }

    const lowStockThreshold =
      lowIdx >= 0 && (cols[lowIdx] ?? '').trim() !== '' ? parseIntCell(cols[lowIdx]) : undefined;
    if (lowStockThreshold === null) {
      return {
        rowNum,
        rawSku: sku,
        rawName: name,
        payload: null,
        error: 'Threshold must be a non-negative integer.',
      };
    }

    const payload: BulkImportRowPayload = {
      sku,
      name,
      description: descIdx >= 0 ? (cols[descIdx] ?? '').trim() : '',
      categoryName: catIdx >= 0 ? (cols[catIdx] ?? '').trim() : undefined,
      costCents,
      sellCents,
      stockQty,
      lowStockThreshold,
      active: activeIdx >= 0 ? parseBoolCell(cols[activeIdx], true) : true,
      trackStock: trackIdx >= 0 ? parseBoolCell(cols[trackIdx], true) : true,
    };
    return { rowNum, rawSku: sku, rawName: name, payload };
  });
}

export function BulkImportDialog({
  storeId,
  currency,
  sym,
  canSeeCost,
}: {
  storeId: string;
  currency: string;
  sym: string | undefined;
  canSeeCost: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [csvText, setCsvText] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const preview = React.useMemo(
    () => (csvText.trim() ? parseCatalogCsv(csvText, canSeeCost) : []),
    [csvText, canSeeCost],
  );
  const validRows = preview
    .map((p) => p.payload)
    .filter((p): p is BulkImportRowPayload => p !== null);
  const errorCount = preview.filter((p) => p.error).length;

  function downloadTemplate() {
    const headers = [
      'SKU',
      'Name',
      'Description',
      'Category',
      ...(canSeeCost ? [`Cost (${currency})`] : []),
      `Sell (${currency})`,
      'Stock Qty',
      'Low Stock Threshold',
      'Active',
      'Track Stock',
    ];
    const sample = [
      'TEA-GRN-50',
      'Green Tea 50g',
      'Loose leaf organic green tea',
      'Beverages',
      ...(canSeeCost ? ['2.50'] : []),
      '4.99',
      '25',
      '5',
      'yes',
      'yes',
    ];
    const csv = `\ufeff${buildCsv(headers, [sample])}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'products-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function onFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2_000_000) {
      toast.error('CSV file must be under 2 MB.');
      return;
    }
    const text = await file.text();
    setCsvText(text);
  }

  async function handleImport() {
    if (validRows.length === 0 || errorCount > 0) {
      toast.error('Fix any CSV errors before importing.');
      return;
    }
    setBusy(true);
    const res = await bulkImportProducts(storeId, validRows);
    setBusy(false);
    if ('error' in res && res.error) {
      toast.error(res.error);
      return;
    }
    if ('ok' in res && res.ok) {
      toast.success(
        `Imported catalog: ${res.createdCount} created, ${res.updatedCount} updated.`,
      );
    }
    setCsvText('');
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-9 gap-1.5">
          <Upload className="h-4 w-4" /> Import CSV
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-primary" />
            Bulk import catalog from CSV
          </DialogTitle>
          <DialogDescription>
            Upload or paste a CSV matching SKU and Sell price. Existing SKUs are updated in place;
            new categories are created automatically.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept=".csv,text/csv"
                onChange={onFileSelected}
                className="hidden"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5" /> Choose .csv file
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={downloadTemplate}>
                <Download className="h-3.5 w-3.5" /> Download template
              </Button>
            </div>
            {preview.length > 0 && (
              <div className="flex items-center gap-2 text-xs tabular-nums">
                <Badge variant="secondary">{validRows.length} ready</Badge>
                {errorCount > 0 && <Badge variant="destructive">{errorCount} errors</Badge>}
              </div>
            )}
          </div>

          <Textarea
            rows={5}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder="SKU,Name,Description,Category,Sell,Stock Qty&#10;RICE-5KG,Rice 5kg,Long grain white rice,Pantry,12.50,40"
            className="font-mono text-xs"
          />

          {preview.length > 0 && (
            <div className="max-h-56 overflow-y-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12">Row</TableHead>
                    <TableHead>SKU</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead className="text-right">Sell</TableHead>
                    <TableHead className="text-right">Stock</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview.slice(0, 50).map((item) => (
                    <TableRow key={item.rowNum}>
                      <TableCell className="text-xs tabular-nums text-muted-foreground">
                        {item.rowNum}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{item.rawSku || '—'}</TableCell>
                      <TableCell className="text-xs font-medium">{item.rawName || '—'}</TableCell>
                      <TableCell className="text-right text-xs tabular-nums">
                        {item.payload
                          ? formatMoney(item.payload.sellCents, currency, sym)
                          : '—'}
                      </TableCell>
                      <TableCell className="text-right text-xs tabular-nums">
                        {item.payload?.stockQty !== undefined ? item.payload.stockQty : 'Keep'}
                      </TableCell>
                      <TableCell className="text-xs">
                        {item.error ? (
                          <span className="text-destructive">{item.error}</span>
                        ) : (
                          <span className="text-success">Valid</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {preview.length > 50 && (
                <div className="border-t bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground">
                  Showing first 50 of {preview.length} rows.
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={busy || validRows.length === 0 || errorCount > 0}
            onClick={handleImport}
          >
            {busy ? 'Importing…' : `Import ${validRows.length || ''} products`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
