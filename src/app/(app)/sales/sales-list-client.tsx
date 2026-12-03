'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Search, ShoppingCart, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn, formatMoney } from '@/lib/utils';
import type { SalePaymentMethod, SaleStatus } from '@/lib/types';

export interface SaleRowView {
  id: string;
  receiptNumber: string;
  createdAt: string;
  itemCount: number;
  customerName: string | null;
  cashierName: string | null;
  paymentMethod: SalePaymentMethod;
  totalCents: number;
  status: SaleStatus;
}

interface Props {
  sales: SaleRowView[];
  currency: string;
  currencySymbol?: string;
}

export function SalesListClient({ sales, currency, currencySymbol }: Props) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | SaleStatus>('all');
  const [methodFilter, setMethodFilter] = useState<'all' | SalePaymentMethod>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sales.filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (methodFilter !== 'all' && s.paymentMethod !== methodFilter) return false;
      if (!q) return true;
      return (
        s.receiptNumber.toLowerCase().includes(q) ||
        (s.customerName?.toLowerCase().includes(q) ?? false) ||
        (s.cashierName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [sales, query, statusFilter, methodFilter]);

  const filteredTotalCents = useMemo(
    () => filtered.reduce((sum, s) => sum + s.totalCents, 0),
    [filtered],
  );

  return (
    <div className="space-y-4">
      {/* Search & Filter Controls */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search receipt #, customer, cashier…"
            className="h-10 pl-9 pr-8"
            aria-label="Search sales"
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

        <div className="flex flex-wrap items-center gap-2">
          <div className="scroll-thin flex items-center gap-1 overflow-x-auto">
            {[
              { id: 'all' as const, label: 'All statuses' },
              { id: 'completed' as const, label: 'Completed' },
              { id: 'partial_refund' as const, label: 'Partial refund' },
              { id: 'refunded' as const, label: 'Refunded' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={cn(
                  'inline-flex h-9 shrink-0 items-center rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap transition-colors',
                  statusFilter === tab.id
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter by payment method"
            value={methodFilter}
            onChange={(e) => setMethodFilter(e.target.value as 'all' | SalePaymentMethod)}
            className="h-9 rounded-lg border border-input bg-card px-2.5 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-ring"
          >
            <option value="all">All methods</option>
            <option value="cash">Cash</option>
            <option value="mobile">Mobile money</option>
            <option value="card">Card</option>
            <option value="split">Split tender</option>
            <option value="other">Other</option>
          </select>
        </div>
      </div>

      {sales.length > 0 && (
        <div className="text-xs tabular-nums text-muted-foreground">
          Showing <strong className="text-foreground">{filtered.length}</strong> transaction
          {filtered.length === 1 ? '' : 's'} · Gross total{' '}
          <strong className="text-foreground">{formatMoney(filteredTotalCents, currency, currencySymbol)}</strong>
        </div>
      )}

      {filtered.length === 0 ? (
        <Card>
          <CardContent className="p-6">
            <EmptyState
              icon={<ShoppingCart className="h-6 w-6" />}
              title={sales.length === 0 ? 'No sales recorded yet' : 'No matching receipts'}
              description={
                sales.length === 0
                  ? 'Transactions you record at the cash register will appear here.'
                  : 'Try another receipt number, customer name, or filter.'
              }
            />
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Mobile Cards */}
          <div className="grid gap-2.5 md:hidden">
            {filtered.map((s) => (
              <Link key={s.id} href={`/sales/${s.id}`} className="block">
                <Card className="transition-colors hover:border-primary/40 active:scale-[0.99]">
                  <CardContent className="p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold">{s.receiptNumber}</span>
                          <Badge
                            variant={
                              s.status === 'completed'
                                ? 'secondary'
                                : s.status === 'refunded'
                                  ? 'destructive'
                                  : 'warning'
                            }
                            className="text-[10px]"
                          >
                            {s.status.replace('_', ' ')}
                          </Badge>
                        </div>
                        <div className="mt-1 text-xs text-muted-foreground">
                          {new Date(s.createdAt).toLocaleString()}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1 text-right">
                        <span className="text-base font-bold tabular-nums">
                          {formatMoney(s.totalCents, currency, currencySymbol)}
                        </span>
                        <ChevronRight className="h-4 w-4 text-muted-foreground" />
                      </div>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 border-t pt-2 text-xs text-muted-foreground">
                      <span className="tabular-nums">
                        {s.itemCount} item{s.itemCount === 1 ? '' : 's'}
                      </span>
                      <span>·</span>
                      <span className="capitalize">{s.paymentMethod}</span>
                      {s.customerName && (
                        <>
                          <span>·</span>
                          <span className="truncate text-foreground">{s.customerName}</span>
                        </>
                      )}
                      {s.cashierName && (
                        <>
                          <span>·</span>
                          <span className="truncate">By {s.cashierName}</span>
                        </>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>

          {/* Desktop Table */}
          <Card className="hidden md:block">
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Receipt</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead className="text-right">Items</TableHead>
                    <TableHead>Customer</TableHead>
                    <TableHead>Cashier</TableHead>
                    <TableHead>Method</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead className="text-right">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell>
                        <Link className="font-medium hover:underline" href={`/sales/${s.id}`}>
                          {s.receiptNumber}
                        </Link>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                        {new Date(s.createdAt).toLocaleString()}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{s.itemCount}</TableCell>
                      <TableCell>{s.customerName ?? <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell>{s.cashierName ?? <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell className="capitalize">{s.paymentMethod}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {formatMoney(s.totalCents, currency, currencySymbol)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Badge
                          variant={
                            s.status === 'completed'
                              ? 'secondary'
                              : s.status === 'refunded'
                                ? 'destructive'
                                : 'warning'
                          }
                        >
                          {s.status.replace('_', ' ')}
                        </Badge>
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
  );
}
