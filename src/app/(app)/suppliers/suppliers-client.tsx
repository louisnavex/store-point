'use client';

import { useMemo, useState } from 'react';
import { Search, Truck, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn, formatDate, formatMoney } from '@/lib/utils';
import type { SupplierWithStats } from '@/lib/db/repositories/procurement.repo';
import { AddSupplierDialog, ArchiveSupplierButton, EditSupplierDialog } from './supplier-dialog';

interface Props {
  storeId: string;
  suppliers: SupplierWithStats[];
  currency: string;
  currencySymbol?: string;
  canManage: boolean;
}

export function SuppliersClient({ storeId, suppliers, currency, currencySymbol, canManage }: Props) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'active' | 'payable' | 'archived' | 'all'>('active');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (filter === 'active' && s.status !== 'active') return false;
      if (filter === 'payable' && s.outstandingCents <= 0) return false;
      if (filter === 'archived' && s.status !== 'archived') return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.contactName.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q)
      );
    });
  }, [suppliers, query, filter]);

  const activeCount = useMemo(() => suppliers.filter((s) => s.status === 'active').length, [suppliers]);
  const payableCount = useMemo(() => suppliers.filter((s) => s.outstandingCents > 0).length, [suppliers]);
  const archivedCount = useMemo(() => suppliers.filter((s) => s.status === 'archived').length, [suppliers]);

  return (
    <div className="space-y-4">
      {/* Search & Filter Controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search supplier, contact, phone…"
            className="h-10 pl-9 pr-8"
            aria-label="Search suppliers"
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
            { id: 'active' as const, label: `Active (${activeCount})` },
            { id: 'payable' as const, label: `Unpaid (${payableCount})` },
            ...(archivedCount > 0 ? [{ id: 'archived' as const, label: `Archived (${archivedCount})` }] : []),
            { id: 'all' as const, label: `All (${suppliers.length})` },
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
              icon={<Truck className="h-6 w-6" />}
              title={suppliers.length === 0 ? 'No suppliers yet' : 'No matching suppliers'}
              description={
                suppliers.length === 0
                  ? canManage
                    ? 'Add your first supplier, then raise a purchase order to restock.'
                    : 'Suppliers added by a manager will appear here.'
                  : 'Try another search query or filter tab.'
              }
              action={suppliers.length === 0 && canManage ? <AddSupplierDialog storeId={storeId} /> : undefined}
            />
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Mobile Cards */}
          <div className="grid gap-3 md:hidden">
            {filtered.map((supplier) => (
              <Card key={supplier.id}>
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold">{supplier.name}</div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        {[supplier.contactName, supplier.phone, supplier.email].filter(Boolean).join(' · ') || 'No contact info'}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {supplier.status === 'archived' && <Badge variant="muted">Archived</Badge>}
                      {supplier.status === 'active' && supplier.openOrderCount > 0 && (
                        <Badge variant="warning">{supplier.openOrderCount} open</Badge>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-2 border-t pt-2.5 text-xs">
                    <div>
                      <div className="text-[11px] text-muted-foreground">Orders</div>
                      <div className="mt-0.5 font-semibold tabular-nums">{supplier.orderCount}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted-foreground">Received</div>
                      <div className="mt-0.5 font-semibold tabular-nums">
                        {formatMoney(supplier.totalReceivedCents, currency, currencySymbol)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted-foreground">Payable</div>
                      <div className="mt-0.5 font-semibold tabular-nums">
                        {supplier.outstandingCents > 0 ? (
                          <span className="text-amber-600 dark:text-amber-400">
                            {formatMoney(supplier.outstandingCents, currency, currencySymbol)}
                          </span>
                        ) : (
                          '—'
                        )}
                      </div>
                    </div>
                  </div>

                  {canManage && supplier.status === 'active' && (
                    <div className="mt-3 flex items-center justify-end gap-2 border-t pt-2.5">
                      <EditSupplierDialog storeId={storeId} supplier={supplier} />
                      <ArchiveSupplierButton storeId={storeId} supplier={supplier} />
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Desktop Table */}
          <Card className="hidden md:block">
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Supplier</TableHead>
                    <TableHead>Contact</TableHead>
                    <TableHead className="text-right">Orders</TableHead>
                    <TableHead className="text-right">Received</TableHead>
                    <TableHead className="text-right">Outstanding</TableHead>
                    <TableHead className="hidden text-right lg:table-cell">Last order</TableHead>
                    {canManage && <TableHead className="w-40 text-right">Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((supplier) => (
                    <TableRow key={supplier.id}>
                      <TableCell>
                        <div className="font-medium">{supplier.name}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          {supplier.status === 'archived' && <Badge variant="muted">Archived</Badge>}
                          {supplier.status === 'active' && supplier.openOrderCount > 0 && (
                            <Badge variant="warning">{supplier.openOrderCount} open</Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {[supplier.contactName, supplier.phone, supplier.email].filter(Boolean).join(' · ') || '—'}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{supplier.orderCount}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatMoney(supplier.totalReceivedCents, currency, currencySymbol)}
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {supplier.outstandingCents > 0 ? (
                          <span className="text-amber-600 dark:text-amber-400">
                            {formatMoney(supplier.outstandingCents, currency, currencySymbol)}
                          </span>
                        ) : (
                          <span className="font-normal text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="hidden text-right text-xs tabular-nums text-muted-foreground lg:table-cell">
                        {supplier.lastOrderAt ? formatDate(supplier.lastOrderAt) : '—'}
                      </TableCell>
                      {canManage && (
                        <TableCell className="text-right">
                          {supplier.status === 'active' ? (
                            <div className="flex justify-end gap-1">
                              <EditSupplierDialog storeId={storeId} supplier={supplier} />
                              <ArchiveSupplierButton storeId={storeId} supplier={supplier} />
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">Archived</span>
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
