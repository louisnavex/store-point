'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ClipboardCheck, Search } from 'lucide-react';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { submitStocktake } from './actions';

interface StocktakeItem {
  id: string;
  sku: string;
  name: string;
  stockQty: number;
  trackStock: boolean;
}

export function StocktakeDialog({
  storeId,
  products,
}: {
  storeId: string;
  products: StocktakeItem[];
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [reason, setReason] = React.useState('Physical cycle count');
  const [counts, setCounts] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);

  const tracked = React.useMemo(
    () => products.filter((p) => p.trackStock),
    [products],
  );

  React.useEffect(() => {
    if (!open) return;
    const init: Record<string, string> = {};
    for (const p of tracked) {
      init[p.id] = String(p.stockQty);
    }
    setCounts(init);
    setQuery('');
    setReason('Physical cycle count');
  }, [open, tracked]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tracked;
    return tracked.filter(
      (p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q),
    );
  }, [tracked, query]);

  const changedLines = React.useMemo(() => {
    const out: Array<{ productId: string; countedQty: number; delta: number }> = [];
    for (const p of tracked) {
      const raw = counts[p.id];
      if (raw === undefined || raw.trim() === '') continue;
      const num = Number(raw);
      if (!Number.isInteger(num) || num < 0) continue;
      if (num !== p.stockQty) {
        out.push({ productId: p.id, countedQty: num, delta: num - p.stockQty });
      }
    }
    return out;
  }, [tracked, counts]);

  async function handleSubmit() {
    if (changedLines.length === 0) {
      toast.error('No stock counts were changed.');
      return;
    }
    if (!reason.trim() || reason.trim().length < 2) {
      toast.error('Enter a stocktake reason.');
      return;
    }
    setBusy(true);
    const res = await submitStocktake(
      storeId,
      changedLines.map((l) => ({ productId: l.productId, countedQty: l.countedQty })),
      reason.trim(),
    );
    setBusy(false);
    if ('error' in res && res.error) {
      toast.error(res.error);
      return;
    }
    if ('ok' in res && res.ok) {
      toast.success(
        `Stocktake saved: ${res.adjustedCount} product${res.adjustedCount === 1 ? '' : 's'} adjusted (${res.totalDelta > 0 ? '+' : ''}${res.totalDelta} net units).`,
      );
    }
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-9 gap-1.5">
          <ClipboardCheck className="h-4 w-4" /> Stocktake
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ClipboardCheck className="h-5 w-5 text-primary" />
            Batch physical stocktake
          </DialogTitle>
          <DialogDescription>
            Enter physical shelf counts. Only SKUs with a variance from system stock are adjusted
            and logged in the immutable inventory audit.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter by product or SKU…"
                className="pl-9"
              />
            </div>
            <div>
              <Label htmlFor="stocktake-reason" className="sr-only">
                Reason
              </Label>
              <Input
                id="stocktake-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Stocktake note (e.g. Monthly cycle count)"
              />
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead className="text-right">System qty</TableHead>
                  <TableHead className="w-28 text-right">Counted</TableHead>
                  <TableHead className="w-24 text-right">Variance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="py-8 text-center text-sm text-muted-foreground">
                      No tracked products match your search.
                    </TableCell>
                  </TableRow>
                ) : (
                  filtered.map((p) => {
                    const raw = counts[p.id] ?? String(p.stockQty);
                    const parsed = Number(raw);
                    const valid = raw.trim() !== '' && Number.isInteger(parsed) && parsed >= 0;
                    const delta = valid ? parsed - p.stockQty : 0;
                    return (
                      <TableRow key={p.id}>
                        <TableCell>
                          <div className="text-sm font-medium">{p.name}</div>
                          <div className="text-xs text-muted-foreground">SKU {p.sku}</div>
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-sm text-muted-foreground">
                          {p.stockQty}
                        </TableCell>
                        <TableCell className="text-right">
                          <Input
                            type="number"
                            min={0}
                            step={1}
                            value={raw}
                            onChange={(e) =>
                              setCounts((prev) => ({ ...prev, [p.id]: e.target.value }))
                            }
                            className="h-9 w-24 text-right tabular-nums ml-auto"
                            aria-label={`Counted stock for ${p.name}`}
                          />
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {!valid ? (
                            <Badge variant="destructive">Invalid</Badge>
                          ) : delta === 0 ? (
                            <span className="text-xs text-muted-foreground">0</span>
                          ) : (
                            <Badge variant={delta > 0 ? 'success' : 'warning'}>
                              {delta > 0 ? `+${delta}` : delta}
                            </Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </div>

        <DialogFooter className="items-center sm:justify-between">
          <span className="text-xs tabular-nums text-muted-foreground">
            {changedLines.length} SKU{changedLines.length === 1 ? '' : 's'} with variance
          </span>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={busy || changedLines.length === 0}
              onClick={handleSubmit}
            >
              {busy ? 'Applying…' : `Apply ${changedLines.length || ''} adjustment${changedLines.length === 1 ? '' : 's'}`}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
