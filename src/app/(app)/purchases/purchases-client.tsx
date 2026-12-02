'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, ClipboardList, Search, TriangleAlert, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn, formatDate, formatMoney } from '@/lib/utils';
import type { PurchaseOrderListRow, ReorderSuggestion } from '@/lib/db/repositories/procurement.repo';
import type { PurchaseOrderStatus } from '@/lib/types';

function statusVariant(status: PurchaseOrderStatus) {
  if (status === 'received') return 'success' as const;
  if (status === 'partial') return 'warning' as const;
  if (status === 'cancelled') return 'destructive' as const;
  if (status === 'ordered') return 'secondary' as const;
  return 'muted' as const;
}

const STATUS_LABEL: Record<PurchaseOrderStatus, string> = {
  draft: 'Draft',
  ordered: 'Ordered',
  partial: 'Partially received',
  received: 'Received',
  cancelled: 'Cancelled',
};

interface Props {
  orders: PurchaseOrderListRow[];
  suggestions: ReorderSuggestion[];
  currency: string;
  currencySymbol?: string;
  canManage: boolean;
}

export function PurchasesClient({ orders, suggestions, currency, currencySymbol, canManage }: Props) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'open' | 'payable' | 'received' | 'draft'>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return orders.filter((o) => {
      if (filter === 'open' && o.status !== 'ordered' && o.status !== 'partial') return false;
      if (filter === 'payable' && (o.paymentStatus !== 'unpaid' || o.receivedCents <= 0)) return false;
      if (filter === 'received' && o.status !== 'received') return false;
      if (filter === 'draft' && o.status !== 'draft') return false;
      if (!q) return true;
      return o.number.toLowerCase().includes(q) || o.supplierName.toLowerCase().includes(q);
    });
  }, [orders, query, filter]);

  const openCount = useMemo(
    () => orders.filter((o) => o.status === 'ordered' || o.status === 'partial').length,
    [orders],
  );
  const payableCount = useMemo(
    () => orders.filter((o) => o.paymentStatus === 'unpaid' && o.receivedCents > 0).length,
    [orders],
  );

  return (
    <div className="space-y-6">
      {suggestions.length > 0 && (
        <Card className="border-amber-300/60 bg-amber-50/50 dark:bg-amber-950/10">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <TriangleAlert className="h-4 w-4 text-amber-600" /> Low stock reorder suggestions
            </CardTitle>
            <CardDescription>
              {suggestions.length} product{suggestions.length === 1 ? '' : 's'} at or below the low-stock threshold.
              {canManage ? ' Use “Add low-stock items” when creating a purchase order.' : ''}
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {/* Mobile Suggestion Rows */}
            <div className="divide-y md:hidden">
              {suggestions.slice(0, 8).map((s) => (
                <div key={s.productId} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-sm">{s.name}</div>
                    <div className="text-muted-foreground tabular-nums">
                      SKU {s.sku} · In stock {s.stockQty}/{s.lowStockThreshold}
                    </div>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <div className="font-semibold text-amber-700 dark:text-amber-300">+{s.suggestedQty}</div>
                    <div className="text-muted-foreground">{formatMoney(s.estimatedCostCents, currency, currencySymbol)}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Suggestion Table */}
            <div className="hidden md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead className="text-right">In stock</TableHead>
                    <TableHead className="text-right">Threshold</TableHead>
                    <TableHead className="text-right">Suggested qty</TableHead>
                    <TableHead className="text-right">Est. cost</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {suggestions.slice(0, 8).map((suggestion) => (
                    <TableRow key={suggestion.productId}>
                      <TableCell>
                        <div className="font-medium">{suggestion.name}</div>
                        <div className="text-xs text-muted-foreground">{suggestion.sku}</div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{suggestion.stockQty}</TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">
                        {suggestion.lowStockThreshold}
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{suggestion.suggestedQty}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatMoney(suggestion.estimatedCostCents, currency, currencySymbol)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Search & Filter Controls */}
      <div className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search PO number or supplier…"
              className="h-10 pl-9 pr-8"
              aria-label="Search purchase orders"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="scroll-thin flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {[
              { id: 'all' as const, label: `All (${orders.length})` },
              { id: 'open' as const, label: `Open (${openCount})` },
              { id: 'payable' as const, label: `Payable (${payableCount})` },
              { id: 'received' as const, label: 'Received' },
              { id: 'draft' as const, label: 'Drafts' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={cn(
                  'inline-flex h-10 shrink-0 items-center rounded-lg border px-3 text-xs font-medium tabular-nums whitespace-nowrap transition-colors',
                  filter === tab.id
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {filtered.length === 0 ? (
          <Card>
            <CardContent className="p-6">
              <EmptyState
                icon={<ClipboardList className="h-6 w-6" />}
                title={orders.length === 0 ? 'No purchase orders yet' : 'No matching purchase orders'}
                description={
                  orders.length === 0
                    ? canManage
                      ? 'Create a purchase order to restock, then receive it when the delivery arrives.'
                      : 'Purchase orders raised by a manager will appear here.'
                    : 'Try another PO number, supplier name, or status tab.'
                }
              />
            </CardContent>
          </Card>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="grid gap-2.5 md:hidden">
              {filtered.map((order) => (
                <Link key={order.id} href={`/purchases/${order.id}`} className="block">
                  <Card className="transition-colors hover:border-primary/40 active:scale-[0.99]">
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold">{order.number}</span>
                            <Badge variant={statusVariant(order.status)}>{STATUS_LABEL[order.status]}</Badge>
                          </div>
                          <div className="mt-1 truncate text-xs font-medium text-foreground">
                            {order.supplierName}
                          </div>
                          <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                            {order.lineCount} line{order.lineCount === 1 ? '' : 's'}
                            {order.orderedAt ? ` · ${formatDate(order.orderedAt)}` : ' · not placed'}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1 text-right">
                          <div>
                            <div className="text-sm font-bold tabular-nums">
                              {formatMoney(order.totalCents, order.currency, currencySymbol)}
                            </div>
                            <div className="mt-1">
                              {order.paymentStatus === 'paid' ? (
                                <Badge variant="success" className="text-[10px]">
                                  Paid
                                </Badge>
                              ) : order.receivedCents > 0 ? (
                                <Badge variant="warning" className="text-[10px]">
                                  Payable
                                </Badge>
                              ) : null}
                            </div>
                          </div>
                          <ChevronRight className="h-4 w-4 text-muted-foreground" />
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                </Link>
              ))}
            </div>

            {/* Desktop Table */}
            <Card className="hidden md:block">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Purchase orders</CardTitle>
                <CardDescription>Stock only moves when a receipt is recorded.</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Order</TableHead>
                      <TableHead>Supplier</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="hidden lg:table-cell">Expected</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead className="text-right">Received</TableHead>
                      <TableHead className="text-right">Payment</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((order) => (
                      <TableRow key={order.id}>
                        <TableCell>
                          <Link className="font-medium hover:underline" href={`/purchases/${order.id}`}>
                            {order.number}
                          </Link>
                          <div className="text-xs text-muted-foreground tabular-nums">
                            {order.lineCount} line{order.lineCount === 1 ? '' : 's'}
                            {order.orderedAt ? ` · ${formatDate(order.orderedAt)}` : ' · not placed'}
                          </div>
                        </TableCell>
                        <TableCell>{order.supplierName}</TableCell>
                        <TableCell>
                          <Badge variant={statusVariant(order.status)}>{STATUS_LABEL[order.status]}</Badge>
                        </TableCell>
                        <TableCell className="hidden tabular-nums text-muted-foreground lg:table-cell">
                          {order.expectedAt ? formatDate(order.expectedAt) : '—'}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatMoney(order.totalCents, order.currency, currencySymbol)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground">
                          {formatMoney(order.receivedCents, order.currency, currencySymbol)}
                        </TableCell>
                        <TableCell className="text-right">
                          {order.paymentStatus === 'paid' ? (
                            <Badge variant="success">Paid</Badge>
                          ) : order.receivedCents > 0 ? (
                            <Badge variant="warning">Payable</Badge>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
