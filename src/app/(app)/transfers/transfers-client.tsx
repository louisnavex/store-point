'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  Copy,
  PackageCheck,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { FormLabel } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatMoney } from '@/lib/utils';
import type { TransferWithDetails } from '@/lib/db/repositories/transfers.repo';
import { cloneCatalogProducts, executeStockTransfer } from './actions';

export interface TransferStoreProduct {
  id: string;
  sku: string;
  name: string;
  stockQty: number;
  sellCents: number;
  trackStock: 0 | 1;
  active: 0 | 1;
}

export interface TransferStoreOption {
  id: string;
  name: string;
  currency: string;
  currencySymbol?: string;
  canAdjust: boolean;
  canWriteProducts: boolean;
  products: TransferStoreProduct[];
}

export function TransfersClient({
  activeStoreId,
  stores,
  history,
}: {
  activeStoreId: string;
  stores: TransferStoreOption[];
  history: TransferWithDetails[];
}) {
  const router = useRouter();
  const [tab, setTab] = React.useState<'transfer' | 'clone'>('transfer');

  const adjustableStores = stores.filter((s) => s.canAdjust);
  const writableStores = stores.filter((s) => s.canWriteProducts);

  const defaultFrom =
    adjustableStores.find((s) => s.id === activeStoreId)?.id ?? adjustableStores[0]?.id ?? stores[0]?.id ?? '';
  const defaultTo =
    adjustableStores.find((s) => s.id !== defaultFrom)?.id ?? stores.find((s) => s.id !== defaultFrom)?.id ?? '';

  const [fromStoreId, setFromStoreId] = React.useState(defaultFrom);
  const [toStoreId, setToStoreId] = React.useState(defaultTo);
  const [search, setSearch] = React.useState('');
  const [note, setNote] = React.useState('');
  const [autoCreateMissing, setAutoCreateMissing] = React.useState(true);
  const [lines, setLines] = React.useState<Array<{ fromProductId: string; qty: number }>>([]);
  const [busyTransfer, setBusyTransfer] = React.useState(false);

  // Clone state
  const [cloneFromId, setCloneFromId] = React.useState(activeStoreId || stores[0]?.id || '');
  const [cloneToId, setCloneToId] = React.useState(
    writableStores.find((s) => s.id !== (activeStoreId || stores[0]?.id))?.id ?? '',
  );
  const [cloneSearch, setCloneSearch] = React.useState('');
  const [selectedCloneIds, setSelectedCloneIds] = React.useState<Set<string>>(new Set());
  const [busyClone, setBusyClone] = React.useState(false);

  const fromStore = stores.find((s) => s.id === fromStoreId);
  const toStore = stores.find((s) => s.id === toStoreId);
  const destSkuMap = React.useMemo(() => {
    const map = new Map<string, TransferStoreProduct>();
    for (const p of toStore?.products ?? []) {
      map.set(p.sku.toLowerCase(), p);
    }
    return map;
  }, [toStore]);

  const sourceTransferCandidates = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return (fromStore?.products ?? []).filter(
      (p) =>
        p.active === 1 &&
        p.trackStock === 1 &&
        p.stockQty > 0 &&
        (!q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)),
    );
  }, [fromStore, search]);

  const lineProductIds = new Set(lines.map((l) => l.fromProductId));

  function addLine(productId: string) {
    if (lineProductIds.has(productId)) return;
    setLines((prev) => [...prev, { fromProductId: productId, qty: 1 }]);
  }

  function updateQty(productId: string, qty: number) {
    const prod = fromStore?.products.find((p) => p.id === productId);
    const max = prod?.stockQty ?? 1;
    const clamped = Math.max(1, Math.min(max, Math.floor(qty) || 1));
    setLines((prev) => prev.map((l) => (l.fromProductId === productId ? { ...l, qty: clamped } : l)));
  }

  function removeLine(productId: string) {
    setLines((prev) => prev.filter((l) => l.fromProductId !== productId));
  }

  async function submitTransfer(e: React.FormEvent) {
    e.preventDefault();
    if (!fromStoreId || !toStoreId || fromStoreId === toStoreId) {
      toast.error('Choose two different stores.');
      return;
    }
    if (lines.length === 0) {
      toast.error('Add at least one item to transfer.');
      return;
    }
    setBusyTransfer(true);
    const res = await executeStockTransfer({
      fromStoreId,
      toStoreId,
      note,
      autoCreateMissing: Boolean(toStore?.canWriteProducts && autoCreateMissing),
      lines,
    });
    setBusyTransfer(false);
    if ('error' in res && res.error) {
      toast.error(res.error);
      return;
    }
    if ('ok' in res && res.ok) {
      toast.success(`Transfer ${res.number} completed (${res.totalQty} units moved)`);
    }
    setLines([]);
    setNote('');
    router.refresh();
  }

  // Catalog clone helpers
  const cloneFromStore = stores.find((s) => s.id === cloneFromId);
  const cloneToStore = stores.find((s) => s.id === cloneToId);
  const cloneDestSkus = React.useMemo(() => {
    return new Set((cloneToStore?.products ?? []).map((p) => p.sku.toLowerCase()));
  }, [cloneToStore]);

  const cloneCandidates = React.useMemo(() => {
    const q = cloneSearch.trim().toLowerCase();
    return (cloneFromStore?.products ?? []).filter(
      (p) => !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q),
    );
  }, [cloneFromStore, cloneSearch]);

  const missingInCloneDest = React.useMemo(
    () => cloneCandidates.filter((p) => !cloneDestSkus.has(p.sku.toLowerCase())),
    [cloneCandidates, cloneDestSkus],
  );

  function toggleCloneId(id: string) {
    setSelectedCloneIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAllMissing() {
    setSelectedCloneIds(new Set(missingInCloneDest.map((p) => p.id)));
  }

  async function submitClone() {
    if (!cloneFromId || !cloneToId || cloneFromId === cloneToId) {
      toast.error('Choose two different stores.');
      return;
    }
    if (selectedCloneIds.size === 0) {
      toast.error('Select at least one product to copy.');
      return;
    }
    setBusyClone(true);
    const res = await cloneCatalogProducts({
      fromStoreId: cloneFromId,
      toStoreId: cloneToId,
      productIds: Array.from(selectedCloneIds),
    });
    setBusyClone(false);
    if ('error' in res && res.error) {
      toast.error(res.error);
      return;
    }
    if ('ok' in res && res.ok) {
      toast.success(
        `Copied ${res.createdCount} product${res.createdCount === 1 ? '' : 's'}${
          res.skippedCount ? ` (${res.skippedCount} already existed)` : ''
        }`,
      );
    }
    setSelectedCloneIds(new Set());
    router.refresh();
  }

  return (
    <div className="space-y-6">
      {/* Segmented control */}
      <div className="inline-flex rounded-lg border bg-muted/50 p-1">
        <button
          type="button"
          onClick={() => setTab('transfer')}
          className={`flex items-center gap-2 whitespace-nowrap rounded-md px-3.5 py-2 text-sm font-medium transition-colors ${
            tab === 'transfer'
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <ArrowLeftRight className="h-4 w-4" /> Stock transfer
        </button>
        <button
          type="button"
          onClick={() => setTab('clone')}
          className={`flex items-center gap-2 whitespace-nowrap rounded-md px-3.5 py-2 text-sm font-medium transition-colors ${
            tab === 'clone'
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <Copy className="h-4 w-4" /> Copy catalog
        </button>
      </div>

      {tab === 'transfer' ? (
        <div className="grid gap-6 lg:grid-cols-5">
          {/* Left: transfer builder */}
          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle className="text-base">New inter-store stock transfer</CardTitle>
              <CardDescription>
                Atomically debit inventory from the source branch and credit the destination branch by SKU.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={submitTransfer} className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <FormLabel required>From store</FormLabel>
                    <select
                      value={fromStoreId}
                      onChange={(e) => {
                        const nextFrom = e.target.value;
                        setFromStoreId(nextFrom);
                        setLines([]);
                        if (toStoreId === nextFrom) {
                          const alt = adjustableStores.find((s) => s.id !== nextFrom);
                          if (alt) setToStoreId(alt.id);
                        }
                      }}
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    >
                      {adjustableStores.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.currency})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <FormLabel required>To store</FormLabel>
                    <select
                      value={toStoreId}
                      onChange={(e) => setToStoreId(e.target.value)}
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    >
                      {adjustableStores
                        .filter((s) => s.id !== fromStoreId)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.currency})
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                {toStore?.canWriteProducts && (
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-md border bg-muted/30 p-3 text-sm">
                    <input
                      type="checkbox"
                      checked={autoCreateMissing}
                      onChange={(e) => setAutoCreateMissing(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-input accent-primary"
                    />
                    <span>
                      <span className="font-medium">Auto-create missing SKUs in {toStore.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        If a transferred SKU does not exist in {toStore.name} yet, create the listing automatically with matching category and price.
                      </span>
                    </span>
                  </label>
                )}

                <div>
                  <FormLabel hint="Optional dispatch note recorded in both stores' inventory audits">
                    Transfer note
                  </FormLabel>
                  <Input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Weekly branch restock · Driver batch #2"
                    maxLength={240}
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">Selected items ({lines.length})</span>
                    {lines.length > 0 && (
                      <span className="text-xs font-medium tabular-nums text-muted-foreground">
                        Total units: {lines.reduce((acc, l) => acc + l.qty, 0)}
                      </span>
                    )}
                  </div>

                  {lines.length === 0 ? (
                    <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                      Pick products from {fromStore?.name ?? 'the source store'} on the right to add them to this transfer.
                    </div>
                  ) : (
                    <div className="divide-y rounded-md border">
                      {lines.map((line) => {
                        const src = fromStore?.products.find((p) => p.id === line.fromProductId);
                        if (!src) return null;
                        const dest = destSkuMap.get(src.sku.toLowerCase());
                        return (
                          <div
                            key={line.fromProductId}
                            className="flex flex-wrap items-center justify-between gap-3 p-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-sm font-medium">{src.name}</div>
                              <div className="text-xs tabular-nums text-muted-foreground">
                                SKU {src.sku} · {fromStore?.name}: {src.stockQty} → {src.stockQty - line.qty} ·{' '}
                                {toStore?.name}: {dest ? `${dest.stockQty} → ${dest.stockQty + line.qty}` : `New (${line.qty})`}
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <Input
                                type="number"
                                min={1}
                                max={src.stockQty}
                                value={line.qty}
                                onChange={(e) => updateQty(line.fromProductId, Number(e.target.value))}
                                className="h-9 w-20 text-right tabular-nums"
                                aria-label={`Quantity for ${src.name}`}
                              />
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => removeLine(line.fromProductId)}
                                className="h-9 w-9 p-0 text-destructive"
                                aria-label={`Remove ${src.name}`}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <Button
                  type="submit"
                  disabled={busyTransfer || lines.length === 0 || !fromStoreId || !toStoreId || fromStoreId === toStoreId}
                  className="w-full sm:w-auto"
                >
                  <PackageCheck className="h-4 w-4" />
                  {busyTransfer ? 'Transferring stock…' : 'Complete stock transfer'}
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* Right: source product picker */}
          <Card className="lg:col-span-2">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">
                Available in {fromStore?.name ?? 'source'}
              </CardTitle>
              <CardDescription>Click a product to stage it for transfer.</CardDescription>
              <div className="relative pt-2">
                <Search className="pointer-events-none absolute left-3 top-5 h-4 w-4 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by name or SKU…"
                  className="pl-9"
                />
              </div>
            </CardHeader>
            <CardContent className="max-h-[26rem] overflow-y-auto p-0 scroll-thin">
              {sourceTransferCandidates.length === 0 ? (
                <div className="p-6 text-center text-sm text-muted-foreground">
                  No in-stock tracked products match your filter.
                </div>
              ) : (
                <div className="divide-y">
                  {sourceTransferCandidates.map((p) => {
                    const added = lineProductIds.has(p.id);
                    const dest = destSkuMap.get(p.sku.toLowerCase());
                    return (
                      <div key={p.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium">{p.name}</div>
                          <div className="text-xs tabular-nums text-muted-foreground">
                            {p.sku} · On hand: {p.stockQty}
                            {dest ? ` · Dest: ${dest.stockQty}` : ' · Not in dest'}
                          </div>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant={added ? 'secondary' : 'outline'}
                          disabled={added}
                          onClick={() => addLine(p.id)}
                          className="shrink-0 whitespace-nowrap"
                        >
                          {added ? (
                            <>
                              <Check className="h-3.5 w-3.5" /> Added
                            </>
                          ) : (
                            <>
                              <Plus className="h-3.5 w-3.5" /> Add
                            </>
                          )}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Copy catalog products across stores</CardTitle>
            <CardDescription>
              Push SKUs, prices, descriptions, categories, and photos to another branch. Copied items start with 0 stock so inventory stays accurate.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <FormLabel required>Source catalog</FormLabel>
                <select
                  value={cloneFromId}
                  onChange={(e) => {
                    setCloneFromId(e.target.value);
                    setSelectedCloneIds(new Set());
                  }}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.products.length} products)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <FormLabel required>Destination store</FormLabel>
                <select
                  value={cloneToId}
                  onChange={(e) => {
                    setCloneToId(e.target.value);
                    setSelectedCloneIds(new Set());
                  }}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  {writableStores
                    .filter((s) => s.id !== cloneFromId)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.currency})
                      </option>
                    ))}
                </select>
              </div>
            </div>

            {writableStores.filter((s) => s.id !== cloneFromId).length === 0 ? (
              <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                You need product write permission in at least one other store to copy catalog listings.
              </div>
            ) : (
              <>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="relative flex-1 sm:max-w-xs">
                    <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                    <Input
                      value={cloneSearch}
                      onChange={(e) => setCloneSearch(e.target.value)}
                      placeholder="Filter SKUs…"
                      className="pl-9"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={selectAllMissing}
                      disabled={missingInCloneDest.length === 0}
                    >
                      Select missing ({missingInCloneDest.length})
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={busyClone || selectedCloneIds.size === 0}
                      onClick={submitClone}
                    >
                      <Copy className="h-4 w-4" />
                      {busyClone
                        ? 'Copying…'
                        : `Copy ${selectedCloneIds.size || ''} to ${cloneToStore?.name ?? 'store'}`}
                    </Button>
                  </div>
                </div>

                <div className="max-h-[26rem] overflow-y-auto rounded-md border scroll-thin">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-10" />
                        <TableHead>Product</TableHead>
                        <TableHead className="text-right">Price</TableHead>
                        <TableHead>Destination status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {cloneCandidates.map((p) => {
                        const existsInDest = cloneDestSkus.has(p.sku.toLowerCase());
                        const checked = selectedCloneIds.has(p.id);
                        return (
                          <TableRow key={p.id}>
                            <TableCell>
                              <input
                                type="checkbox"
                                disabled={existsInDest}
                                checked={checked}
                                onChange={() => toggleCloneId(p.id)}
                                className="h-4 w-4 rounded border-input accent-primary disabled:opacity-40"
                                aria-label={`Select ${p.name}`}
                              />
                            </TableCell>
                            <TableCell>
                              <div className="font-medium">{p.name}</div>
                              <div className="text-xs text-muted-foreground">SKU {p.sku}</div>
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatMoney(p.sellCents, cloneFromStore?.currency, cloneFromStore?.currencySymbol)}
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              {existsInDest ? 'Already in destination' : 'Ready to copy'}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {/* Transfer history */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Transfer history for active store</CardTitle>
          <CardDescription>
            Append-only log of outbound and inbound stock movements involving this store.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {history.length === 0 ? (
            <div className="p-6 text-center text-sm text-muted-foreground">
              No inter-store transfers recorded for this store yet.
            </div>
          ) : (
            <Table className="min-w-[640px]">
              <TableHeader>
                <TableRow>
                  <TableHead>Transfer</TableHead>
                  <TableHead>Route</TableHead>
                  <TableHead>Items</TableHead>
                  <TableHead className="text-right">Units</TableHead>
                  <TableHead>By</TableHead>
                  <TableHead className="text-right">Date</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((tr) => {
                  const isOutbound = tr.fromStoreId === activeStoreId;
                  return (
                    <TableRow key={tr.id}>
                      <TableCell>
                        <div className="font-mono text-xs font-semibold">{tr.number}</div>
                        <div className="text-xs text-muted-foreground">
                          {isOutbound ? 'Outbound' : 'Inbound'}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5 text-sm font-medium">
                          <span>{tr.fromStoreName}</span>
                          <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
                          <span>{tr.toStoreName}</span>
                        </div>
                        {tr.note && (
                          <div className="max-w-xs truncate text-xs text-muted-foreground">{tr.note}</div>
                        )}
                      </TableCell>
                      <TableCell className="max-w-xs text-xs text-muted-foreground">
                        {tr.items.map((item) => `${item.sku} × ${item.qty}`).join(', ')}
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {isOutbound ? `-${tr.totalQty}` : `+${tr.totalQty}`}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{tr.actorName}</TableCell>
                      <TableCell className="whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground">
                        {new Date(tr.createdAt).toLocaleString()}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
