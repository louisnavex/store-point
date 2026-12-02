'use client';

import * as React from 'react';
import { Search, TrendingUp, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatMoney } from '@/lib/utils';

export interface ProfitProductRow {
  id: string;
  name: string;
  sku: string;
  costCents: number;
  sellCents: number;
  marginPct: number;
  markupPct: number;
  periodQty: number;
  periodRevenueCents: number;
  periodProfitCents: number;
}

type SortKey = 'period_profit' | 'margin_desc' | 'margin_asc' | 'price_desc' | 'name';

export function ProfitClient({
  currency,
  sym,
  periodLabel,
  rows,
}: {
  currency: string;
  sym: string | undefined;
  periodLabel: string;
  rows: ProfitProductRow[];
}) {
  const [query, setQuery] = React.useState('');
  const [sortBy, setSortBy] = React.useState<SortKey>('period_profit');

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? rows.filter((r) => r.name.toLowerCase().includes(q) || r.sku.toLowerCase().includes(q))
      : [...rows];

    list.sort((a, b) => {
      if (sortBy === 'period_profit') {
        if (b.periodProfitCents !== a.periodProfitCents) return b.periodProfitCents - a.periodProfitCents;
        return b.marginPct - a.marginPct;
      }
      if (sortBy === 'margin_desc') return b.marginPct - a.marginPct;
      if (sortBy === 'margin_asc') return a.marginPct - b.marginPct;
      if (sortBy === 'price_desc') return b.sellCents - a.sellCents;
      return a.name.localeCompare(b.name);
    });
    return list;
  }, [rows, query, sortBy]);

  return (
    <Card className="mt-6">
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Per-product margins &amp; {periodLabel.toLowerCase()} profit</CardTitle>
            <CardDescription>
              Compare unit margin and realized profit across active products.
            </CardDescription>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter products…"
                className="h-9 pl-9 pr-8"
                aria-label="Filter products"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                  aria-label="Clear filter"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              aria-label="Sort products"
              className="h-9 rounded-md border border-input bg-background px-3 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="period_profit">Sort: Realized profit</option>
              <option value="margin_desc">Sort: Highest margin %</option>
              <option value="margin_asc">Sort: Lowest margin %</option>
              <option value="price_desc">Sort: Highest price</option>
              <option value="name">Sort: Name (A–Z)</option>
            </select>
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-0">
        {filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<TrendingUp className="h-6 w-6" />}
              title={rows.length === 0 ? 'No active products' : 'No matching products'}
              description={
                rows.length === 0
                  ? 'Add active products to analyze margins and profit.'
                  : 'Try another product name or SKU.'
              }
            />
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="divide-y md:hidden">
              {filtered.map((p) => (
                <div key={p.id} className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold">{p.name}</div>
                      <div className="text-xs text-muted-foreground">SKU {p.sku}</div>
                    </div>
                    <Badge
                      variant={p.marginPct >= 30 ? 'success' : p.marginPct >= 15 ? 'warning' : 'destructive'}
                      className="shrink-0 tabular-nums"
                    >
                      {p.marginPct}% margin
                    </Badge>
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded-md bg-muted/40 p-2.5 text-xs">
                    <div>
                      <div className="text-[11px] text-muted-foreground">Cost</div>
                      <div className="font-medium tabular-nums">
                        {formatMoney(p.costCents, currency, sym)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted-foreground">Sell price</div>
                      <div className="font-semibold tabular-nums">
                        {formatMoney(p.sellCents, currency, sym)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted-foreground">Markup</div>
                      <div className="font-medium tabular-nums text-muted-foreground">+{p.markupPct}%</div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs tabular-nums">
                    <span className="text-muted-foreground">
                      {periodLabel}: {p.periodQty} sold
                    </span>
                    <span className={p.periodProfitCents > 0 ? 'font-semibold text-success' : 'text-muted-foreground'}>
                      {p.periodProfitCents >= 0 ? '+' : ''}
                      {formatMoney(p.periodProfitCents, currency, sym)} profit
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block">
              <Table className="min-w-[640px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead className="text-right">Cost</TableHead>
                    <TableHead className="text-right">Price</TableHead>
                    <TableHead className="text-right">Margin</TableHead>
                    <TableHead className="text-right">Markup</TableHead>
                    <TableHead className="text-right">{periodLabel} sold</TableHead>
                    <TableHead className="text-right">{periodLabel} profit</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell>
                        <div className="font-medium">{p.name}</div>
                        <div className="text-xs text-muted-foreground">SKU {p.sku}</div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatMoney(p.costCents, currency, sym)}
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {formatMoney(p.sellCents, currency, sym)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Badge
                          variant={p.marginPct >= 30 ? 'success' : p.marginPct >= 15 ? 'warning' : 'destructive'}
                          className="tabular-nums"
                        >
                          {p.marginPct}%
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">
                        +{p.markupPct}%
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">
                        {p.periodQty}
                      </TableCell>
                      <TableCell
                        className={`text-right font-semibold tabular-nums ${
                          p.periodProfitCents > 0
                            ? 'text-success'
                            : p.periodProfitCents < 0
                              ? 'text-destructive'
                              : 'text-muted-foreground'
                        }`}
                      >
                        {formatMoney(p.periodProfitCents, currency, sym)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
